/** Stand-ins for the native modules, for the tests in this folder (see run.mjs). */
import { createContext, useEffect, useId, useContext, useRef, useSyncExternalStore } from 'react';

type Fn = (...a: any[]) => any;

export const device = {
  os: 'android' as 'android' | 'ios' | 'web',
  store: new Map<string, string>(),
  secrets: new Map<string, string>(),
  /** Files on the phone, by path. */
  files: new Map<string, string>(),
  /** Storage keys whose next reads fail (key: how many times). */
  failReads: new Map<string, number>(),
  /** A storage key that is only read once `until` is done. */
  slowRead: null as null | { key: string; until: Promise<void> },
  awake: false,
  service: false,
  appState: new Set<(s: string) => void>(),
  /** The Spotify app on the phone (null: not installed, so playback goes through the Web API). */
  remote: null as null | Record<string, Fn>,
};
export function resetDevice() {
  Object.assign(device, { os: 'android', awake: false, service: false, remote: null, slowRead: null });
  device.store.clear();
  device.files.clear();
  nav.went = [];
  nav.params = {};
  nav.blocked.clear();
  nav.focus(true);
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
export const PanResponder = { create: () => ({ panHandlers: {} }) };
export const Text = 'Text';
export const TextInput = 'TextInput';
export const Pressable = 'Pressable';
export const ActivityIndicator = 'ActivityIndicator';
export const Image = 'Image';
export const ScrollView = 'ScrollView';
export const FlatList = 'FlatList';
export const Modal = 'Modal';
export const Switch = 'Switch';
export const StyleSheet = { create: <T>(s: T) => s, hairlineWidth: 1 };
export const Linking = { openURL: async () => undefined };
export const Alert = { alert: () => undefined };
export const useWindowDimensions = () => ({ width: 390, height: 844, scale: 2, fontScale: 1 });
export const AccessibilityInfo = {
  said: [] as string[],
  announceForAccessibility: (text: string) => void AccessibilityInfo.said.push(text),
};
export const PermissionsAndroid = { request: async () => 'granted' };

export const SafeAreaView = 'SafeAreaView';
export const SafeAreaInsetsContext = createContext<{ top: number; bottom: number; left: number; right: number } | null>(
  null,
);
export const useSafeAreaInsets = () => useContext(SafeAreaInsetsContext) ?? { top: 0, bottom: 0, left: 0, right: 0 };
/** The on-screen keyboard. */
export const Keyboard = {
  on: new Map<string, Fn>(),
  addListener: (name: string, fn: Fn) => void Keyboard.on.set(name, fn),
  scheduleLayoutAnimation: () => undefined,
  /** Opens with its top edge at `y`, or closes (null). */
  move: (y: number | null) =>
    y === null
      ? Keyboard.on.get('keyboardDidHide')?.({})
      : Keyboard.on.get('keyboardDidShow')?.({ endCoordinates: { screenY: y } }),
};
/** The open screen: where the app went, and what holds it back (see usePreventRemove). */
export const nav = {
  id: '',
  /** Further parts of the address. */
  params: {} as Record<string, string>,
  went: [] as string[],
  blocked: new Map<string, Fn>(),
  focused: true,
  watchers: new Set<() => void>(),
  /** Another screen opens on top (false) or closes again (true). */
  focus(on: boolean) {
    nav.focused = on;
    for (const w of nav.watchers) w();
  },
  /** Any way out of the screen: back arrow, back button, swipe. */
  leave(to: string) {
    const asks = [...nav.blocked.values()];
    if (!asks.length) nav.went.push(to);
    for (const ask of asks) ask({ repeat: () => nav.went.push(to) });
  },
};
export const router = {
  push: (to: string) => nav.went.push(to),
  back: () => nav.leave('back'),
  replace: (to: string) => nav.leave(to),
  dismissTo: (to: string) => nav.leave(to),
  canGoBack: () => true,
};
export const Stack = { Screen: () => null };
export const useLocalSearchParams = () => ({ id: nav.id, ...nav.params });
export const useIsFocused = () =>
  useSyncExternalStore(
    (w) => {
      nav.watchers.add(w);
      return () => nav.watchers.delete(w);
    },
    () => nav.focused,
  );
export const usePreventRemove = (on: boolean, ask: Fn) => {
  const id = useId();
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
    if (!on) return;
    nav.blocked.set(id, (e) => latest.current(e));
    return () => void nav.blocked.delete(id);
  });
  return () => nav.blocked.delete(id);
};

export const activateKeepAwakeAsync = async () => void (device.awake = true);
export const deactivateKeepAwake = async () => void (device.awake = false);

export const getItemAsync = async (k: string) => device.secrets.get(k) ?? null;
export const setItemAsync = async (k: string, v: string) => void device.secrets.set(k, v);
export const deleteItemAsync = async (k: string) => void device.secrets.delete(k);

export const Paths = { document: 'document', cache: 'cache' };
const joined = (parts: (string | { uri: string })[]) => parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
export class Directory {
  uri: string;
  exists = true;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = joined(parts);
  }
  create() {}
}
export class File {
  uri: string;
  constructor(...parts: (string | { uri: string })[]) {
    this.uri = joined(parts);
  }
  get exists() {
    return device.files.has(this.uri);
  }
  create() {
    device.files.set(this.uri, '');
  }
  delete() {
    device.files.delete(this.uri);
  }
  async write(text: string) {
    device.files.set(this.uri, text);
  }
  async text() {
    return device.files.get(this.uri)!;
  }
}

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
    if (device.slowRead?.key === k) await device.slowRead.until;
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
